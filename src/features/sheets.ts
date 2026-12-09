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
export function parseCsv(source: string, separator = ",") {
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
    } else if (ch === separator || ch === "\r" || ch === "\n") {
      row.push(field);
      field = "";
      afterQuote = false;
      if (ch !== separator) {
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
function decodeCsv(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  }
}

export async function readSheet(file: File) {
  if (file.size > 3_000_000) throw new Error("请选择小于 3 MB 的名单");
  const filename = file.name.toLowerCase();
  if (filename.endsWith(".csv")) {
    let source: string;
    try {
      source = decodeCsv(new Uint8Array(await file.arrayBuffer()));
    } catch {
      throw new Error("无法识别 CSV 编码，请另存为 CSV UTF-8");
    }
    const header = source.trimStart().split(/\r?\n/, 1)[0];
    return parseCsv(
      source,
      header.includes("\t") && !header.includes(",") ? "\t" : ",",
    );
  }
  if (!filename.endsWith(".xlsx"))
    throw new Error("请在 Excel 中另存为 .xlsx 或 .csv 后重试");
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error("无法读取 Excel 文件。请确认文件可以打开，再另存为 .xlsx");
  }
  const sheet = workbook.worksheets.find((item) => item.actualRowCount > 0);
  const rows: string[][] = [];
  sheet?.eachRow((row) => {
    if (row.cellCount > 100 || rows.length >= 511)
      throw new Error("名单最多可包含 500 名学生和 100 列");
    const values = Array.from({ length: row.cellCount }, (_, index) => {
      const cell = row.getCell(index + 1);
      if (cell.formula && cell.result == null)
        throw new Error(
          "工作表第 " +
            row.number +
            " 行有未计算的公式，请在 Excel 中复制并粘贴为值",
        );
      return cell.text;
    });
    if (values.some((value) => value.trim())) rows.push(values);
  });
  return rows;
}
