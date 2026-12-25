import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseXlsxBytes } from "./xlsxPreview";

function buildXlsxBytes(entries: Record<string, string>): Uint8Array {
  const zipped: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(entries)) {
    zipped[path] = strToU8(content);
  }
  return zipSync(zipped);
}

describe("parseXlsxBytes", () => {
  it("parses multi-sheet workbooks with plain/rich shared strings, inline strings, booleans, errors, and formula strings", () => {
    const bytes = buildXlsxBytes({
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets>
            <sheet name="Overview" sheetId="1" r:id="rId1" />
            <sheet name="Q4 Metrics" sheetId="2" r:id="rId2" />
          </sheets>
        </workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml" />
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml" />
        </Relationships>`,
      "xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">
          <si><t>Product</t></si>
          <si><r><t>Rich </t></r><r><rPr><b/></rPr><t>Text &amp; Co</t></r><rPh sb="0" eb="1"><t>ignored</t></rPh></si>
          <si><t>Active</t></si>
          <si><t>Notes</t></si>
        </sst>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
          <sheetData>
            <row r="1">
              <c r="A1" t="s"><v>0</v></c>
              <c r="B1" t="s"><v>2</v></c>
              <c r="C1" t="s"><v>3</v></c>
              <c r="D1" t="inlineStr"><is><t>Status</t></is></c>
              <c r="E1" t="inlineStr"><is><r><t>Err</t></r><r><t>or</t></r></is></c>
            </row>
            <row r="2">
              <c r="A2" t="s"><v>1</v></c>
              <c r="B2" t="b"><v>1</v></c>
              <c r="C2" t="str"><v>Computed &lt;OK&gt;</v></c>
              <c r="D2" t="b"><v>0</v></c>
              <c r="E2" t="e"><v>#DIV/0!</v></c>
            </row>
          </sheetData>
        </worksheet>`,
      "xl/worksheets/sheet2.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
          <sheetData>
            <row r="1">
              <c r="A1" t="inlineStr"><is><t>Region</t></is></c>
              <c r="B1" t="inlineStr"><is><t>Revenue</t></is></c>
            </row>
            <row r="2">
              <c r="A2" t="inlineStr"><is><t>APAC</t></is></c>
              <c r="B2"><v>128500.5</v></c>
            </row>
          </sheetData>
        </worksheet>`,
    });

    const parsed = parseXlsxBytes(bytes);
    expect(parsed.sheets).toHaveLength(2);

    expect(parsed.sheets[0]).toEqual({
      name: "Overview",
      totalRows: 2,
      columnCount: 5,
      truncated: false,
      rows: [
        ["Product", "Active", "Notes", "Status", "Error"],
        ["Rich Text & Co", "TRUE", "Computed <OK>", "FALSE", "#DIV/0!"],
      ],
    });

    expect(parsed.sheets[1]).toEqual({
      name: "Q4 Metrics",
      totalRows: 2,
      columnCount: 2,
      truncated: false,
      rows: [
        ["Region", "Revenue"],
        ["APAC", "128500.5"],
      ],
    });
  });

  it("formats built-in and custom Excel serial dates while leaving numeric formats intact", () => {
    const bytes = buildXlsxBytes({
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets>
            <sheet name="Dates" sheetId="1" r:id="rId1" />
          </sheets>
        </workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Target="worksheets/sheet1.xml" />
        </Relationships>`,
      "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
          <numFmts count="3">
            <numFmt numFmtId="164" formatCode="yyyy/mm/dd" />
            <numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm" />
            <numFmt numFmtId="166" formatCode="#,##0.00" />
          </numFmts>
          <cellXfs count="6">
            <xf numFmtId="0" />
            <xf numFmtId="14" />
            <xf numFmtId="22" />
            <xf numFmtId="164" />
            <xf numFmtId="165" />
            <xf numFmtId="166" />
          </cellXfs>
        </styleSheet>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
          <sheetData>
            <row r="1">
              <c r="A1" t="inlineStr"><is><t>BuiltinDate</t></is></c>
              <c r="B1" t="inlineStr"><is><t>BuiltinDateTime</t></is></c>
              <c r="C1" t="inlineStr"><is><t>CustomDate</t></is></c>
              <c r="D1" t="inlineStr"><is><t>CustomDateTime</t></is></c>
              <c r="E1" t="inlineStr"><is><t>Number</t></is></c>
            </row>
            <row r="2">
              <c r="A2" s="1"><v>45000</v></c>
              <c r="B2" s="2"><v>45000.625</v></c>
              <c r="C2" s="3"><v>45292</v></c>
              <c r="D2" s="4"><v>45292.395833333336</v></c>
              <c r="E2" s="5"><v>45000</v></c>
            </row>
          </sheetData>
        </worksheet>`,
    });

    const parsed = parseXlsxBytes(bytes);
    expect(parsed.sheets).toHaveLength(1);
    expect(parsed.sheets[0]!.rows[1]).toEqual([
      "2023-03-15",
      "2023-03-15 15:00",
      "2024-01-01",
      "2024-01-01 09:30",
      "45000",
    ]);
  });

  it("handles sparse column references (A, D, AA) accurately", () => {
    const bytes = buildXlsxBytes({
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets>
            <sheet name="Sparse" sheetId="1" r:id="rId1" />
          </sheets>
        </workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Target="worksheets/sheet1.xml" />
        </Relationships>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
          <sheetData>
            <row r="1">
              <c r="A1" t="inlineStr"><is><t>ColA</t></is></c>
              <c r="D1" t="inlineStr"><is><t>ColD</t></is></c>
              <c r="AA1" t="inlineStr"><is><t>ColAA</t></is></c>
            </row>
            <row r="10">
              <c r="D10"><v>42</v></c>
              <c r="AA10" t="inlineStr"><is><t>FarRight</t></is></c>
            </row>
          </sheetData>
        </worksheet>`,
    });

    const parsed = parseXlsxBytes(bytes);
    const sheet = parsed.sheets[0]!;
    expect(sheet.columnCount).toBe(27);
    expect(sheet.totalRows).toBe(2);
    expect(sheet.truncated).toBe(false);

    expect(sheet.rows[0]!).toHaveLength(27);
    expect(sheet.rows[0]![0]).toBe("ColA");
    expect(sheet.rows[0]![1]).toBe("");
    expect(sheet.rows[0]![2]).toBe("");
    expect(sheet.rows[0]![3]).toBe("ColD");
    expect(sheet.rows[0]![25]).toBe("");
    expect(sheet.rows[0]![26]).toBe("ColAA");

    expect(sheet.rows[1]![0]).toBe("");
    expect(sheet.rows[1]![3]).toBe("42");
    expect(sheet.rows[1]![26]).toBe("FarRight");
  });

  it("truncates rows when exceeding maxRows and reports totalRows", () => {
    const rowXml = Array.from({ length: 12 }, (_, idx) => {
      const r = idx + 1;
      return `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>Row ${r}</t></is></c><c r="B${r}"><v>${r * 10}</v></c></row>`;
    }).join("");

    const bytes = buildXlsxBytes({
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets>
            <sheet name="Large" sheetId="1" r:id="rId1" />
          </sheets>
        </workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Target="worksheets/sheet1.xml" />
        </Relationships>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
          <sheetData>${rowXml}</sheetData>
        </worksheet>`,
    });

    const parsed = parseXlsxBytes(bytes, { maxRows: 5 });
    const sheet = parsed.sheets[0]!;
    expect(sheet.truncated).toBe(true);
    expect(sheet.totalRows).toBe(12);
    expect(sheet.rows).toHaveLength(5);
    expect(sheet.rows[0]).toEqual(["Row 1", "10"]);
    expect(sheet.rows[4]).toEqual(["Row 5", "50"]);
  });

  it("handles empty worksheets cleanly", () => {
    const bytes = buildXlsxBytes({
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets>
            <sheet name="Blank" sheetId="1" r:id="rId1" />
          </sheets>
        </workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Target="worksheets/sheet1.xml" />
        </Relationships>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
          <sheetData />
        </worksheet>`,
    });

    const parsed = parseXlsxBytes(bytes);
    expect(parsed.sheets).toEqual([
      {
        name: "Blank",
        rows: [],
        totalRows: 0,
        columnCount: 0,
        truncated: false,
      },
    ]);
  });

  it("throws descriptive errors on invalid ZIP bytes or missing workbook.xml", () => {
    expect(() => parseXlsxBytes(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(
      /Invalid Excel file/i,
    );

    const missingWorkbook = buildXlsxBytes({
      "hello.txt": "not an xlsx archive",
    });
    expect(() => parseXlsxBytes(missingWorkbook)).toThrow(
      /missing xl\/workbook\.xml/i,
    );
  });
});
