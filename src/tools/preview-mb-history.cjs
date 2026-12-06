const { readFileSync } = require("node:fs");

const example = [
    {
        transactionDate: "06/12/2026 10:30:00",
        accountNumber: "000000123456",
        refNo: "DEMO-001",
        creditAmount: "15000",
        transactionDesc: "Nạp ví mẫu",
    },
    {
        transactionDate: "06/12/2026 11:00:00",
        accountNumber: "000000123456",
        refNo: "DEMO-002",
        debitAmount: "5000",
        transactionDesc: "Thanh toán mẫu",
    },
];
const vnd = new Intl.NumberFormat("vi-VN");

function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {string} path
 * @param {boolean} [vcb]
 * @returns {readonly Record<string, unknown>[]}
 */
function readHistory(path, vcb = false) {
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

    const rows = isRecord(data) ? (vcb && Object.hasOwn(data, "payments") ? data.payments : data.transactions) : data;
    if (!Array.isArray(rows)) {
        throw new Error(vcb ? 'Cần mảng VCB hoặc đối tượng chứa mảng "transactions" hay "payments".' :
            'Cần mảng giao dịch JSON hoặc đối tượng có trường "transactions" là mảng.');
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
function printHistory(rows, heading = "Lịch sử MB từ file JSON") {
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

if (require.main === module) {
    try {
        const [path, extra] = process.argv.slice(2);
        if (extra !== undefined) throw new Error('Cách dùng: npm run preview:mb -- "đường dẫn file JSON"');
        if (path) printHistory(readHistory(path));
        else printHistory(example, "Lịch sử MB — dữ liệu mẫu");
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Không xem được lịch sử MB.");
        process.exitCode = 1;
    }
}
