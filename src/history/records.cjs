const { readFileSync } = require("node:fs");

const vnd = new Intl.NumberFormat("vi-VN");

function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {string} path
 * @param {readonly string[]} [collections]
 * @returns {readonly Record<string, unknown>[]}
 */
function readHistory(path, collections = ["transactions"]) {
    let source;
    try {
        source = readFileSync(path, "utf8");
    } catch {
        throw new Error("Không đọc được file lịch sử giao dịch. Kiểm tra đường dẫn và quyền đọc.");
    }

    let data;
    try {
        data = JSON.parse(source.replace(/^\uFEFF/, ""));
    } catch {
        throw new Error("File lịch sử cần là JSON hợp lệ.");
    }

    let rows = data;
    if (isRecord(data)) {
        const key = collections.find(name => Object.hasOwn(data, name));
        rows = key ? data[key] : undefined;
    }
    if (!Array.isArray(rows)) {
        const names = collections.join(", ");
        throw new Error(`Cần mảng giao dịch JSON hoặc đối tượng có mảng trong các trường ${names}.`);
    }
    rows.forEach((row, index) => {
        if (!isRecord(row)) throw new Error(`Giao dịch số ${index + 1} cần là đối tượng JSON.`);
    });
    return rows;
}

function text(value) {
    if (typeof value !== "string" && typeof value !== "number") return "—";
    return String(value).replace(/\p{Cc}+/gu, " ").trim() || "—";
}

function money(value) {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value.trim()))) return "—";
    const amount = Number(value);
    return Number.isSafeInteger(amount) && amount > 0 ? vnd.format(amount) : "—";
}

/** @param {readonly object[]} rows */
function printHistory(rows, heading = "Lịch sử giao dịch từ file JSON") {
    const table = rows.map(row => {
        const account = typeof row.accountNumber === "string" ? row.accountNumber.trim() : "";
        return {
            "Thời gian": text(row.transactionDate),
            "Tài khoản": /^\d{6,19}$/.test(account) ? `****${account.slice(-4)}` : "—",
            "Mã giao dịch": text(row.refNo),
            "Tiền vào (đ)": money(row.creditAmount),
            "Tiền ra (đ)": money(row.debitAmount),
            "Nội dung": text(row.transactionDesc),
        };
    });
    console.log(heading);
    if (table.length === 0) console.log("Không có giao dịch trong file.");
    else console.table(table);
}

module.exports = { readHistory, printHistory };
