import ExcelJS from "exceljs";

export function download(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.replace(/[\\/:*?"<>|]/g, "-");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
const safe = (value: string) =>
  /^[\s\uFEFF]*[=+@\-\t\r\n]|^[\t\r\n]/u.test(value) ? "'" + value : value;
export function writeCsv(
  filename: string,
  headers: string[],
  rows: string[][],
) {
  const text = [headers, ...rows]
    .map((row) =>
      row
        .map((value) => '"' + safe(value).replaceAll('"', '""') + '"')
        .join(","),
    )
    .join("\r\n");
  download(
    filename + ".csv",
    new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }),
  );
}
export async function writeExcel(
  filename: string,
  headers: string[],
  rows: string[][],
) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("ClassJournal", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.addRow(headers).font = { bold: true, color: { argb: "FF375646" } };
  headers.forEach((header, index) => {
    sheet.getColumn(index + 1).width = ["备注", "记录"].includes(header)
      ? 50
      : 18;
  });
  rows.forEach((row) => sheet.addRow(row.map(safe)));
  sheet.autoFilter = { from: "A1", to: { row: 1, column: headers.length } };
  const bytes = await workbook.xlsx.writeBuffer();
  download(
    filename + ".xlsx",
    new Blob([new Uint8Array(bytes)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
}
export function parseCsv(source: string) {
  const input = source.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    inQuotes = false,
    afterQuote = false;
  for (let index = 0; index < input.length; index++) {
    const ch = input[index];
    if (inQuotes) {
      if (ch === '"' && input[index + 1] === '"') {
        field += '"';
        index++;
      } else if (ch === '"') {
        inQuotes = false;
        afterQuote = true;
      } else field += ch;
    } else if (ch === "," || ch === "\r" || ch === "\n") {
      row.push(field);
      field = "";
      afterQuote = false;
      if (ch !== ",") {
        if (ch === "\r" && input[index + 1] === "\n") index++;
        rows.push(row);
        row = [];
      }
    } else if (ch === '"' && !field && !afterQuote) inQuotes = true;
    else if (afterQuote || ch === '"') throw new Error("CSV 引号格式有误");
    else field += ch;
  }
  if (inQuotes) throw new Error("CSV 引号未闭合");
  if (row.length || field || afterQuote) rows.push([...row, field]);
  return rows.filter((values) => values.some((value) => value.trim()));
}
export async function readSheet(file: File) {
  if (file.size > 3_000_000) throw new Error("请选择小于 3 MB 的名单");
  if (file.name.toLowerCase().endsWith(".csv"))
    return parseCsv(await file.text());
  if (!file.name.toLowerCase().endsWith(".xlsx"))
    throw new Error("请选择 .xlsx 或 .csv 文件");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  const rows: string[][] = [];
  sheet?.eachRow((row) => {
    if (row.cellCount > 100 || rows.length >= 501)
      throw new Error("名单最多可包含 500 名学生和 100 列");
    const values = Array.from({ length: row.cellCount }, (_, index) => {
      const cell = row.getCell(index + 1);
      if (cell.formula) throw new Error("请先将公式转换为纯文本");
      return cell.text;
    });
    if (values.some(Boolean)) rows.push(values);
  });
  return rows;
}
